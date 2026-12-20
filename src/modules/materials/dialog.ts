/**
 * Material editor dialog (Batch 4 Wave 3) — Manage ▸ Materials,
 * Project Browser material rows.
 *
 * Revit's Material Browser in one card: identity fields (name,
 * category, colour, density, thermal conductivity, cost, unit) and
 * the Graphics layers — surface foreground/background and cut
 * foreground/background, each a fill pattern plus colour. A layer
 * field left at Default inherits the name heuristic, so a material
 * with no graphics defined renders exactly as before; setting a
 * field makes material graphics win over the heuristic and the
 * object style (VG fill overrides still win per view).
 *
 * Every save writes the project material library immediately
 * (persisted in the project document, views repaint). Invalid
 * saves (empty/duplicate name) are named, never claimed.
 */

import type {
  MaterialDef, MaterialGraphics, MaterialPatternLayer,
} from "../projects/types";
import {
  addMaterial, ensureDefaultMaterials, getMaterial, listMaterials,
  removeMaterial, updateMaterial,
} from "./materials";
import {
  fillPatternPreviewFrame, fillPatternsForContext, generateFillPatternGeometry,
} from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";
import { clipLinesToPolygon } from "../filled-regions/polygon";
import { notify as coreNotify } from "../../core/notify";
import { confirmDialog } from "../../features/form-modal";

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  ErrorBrush: "#D13438",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

type LayerKey = keyof MaterialGraphics;
const LAYERS: Array<{ key: LayerKey; label: string; context: "drafting" | "surface" }> = [
  { key: "surfaceForeground", label: "Surface foreground", context: "surface" },
  { key: "surfaceBackground", label: "Surface background", context: "surface" },
  { key: "cutForeground", label: "Cut foreground", context: "drafting" },
  { key: "cutBackground", label: "Cut background", context: "drafting" },
];
const CATEGORIES: MaterialDef["category"][] = [
  "concrete", "steel", "timber", "glass", "insulation", "finish", "mep", "other",
];

let root: HTMLDivElement | null = null;
let styleInjected = false;
let selectedId: string | null = null;
let draft: MaterialDef | null = null;
let draftIsNew = false;
let draftError = "";

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function injectCss(): void {
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-materials-css";
  s.textContent = `
#obs-materials-overlay {
  position: fixed; inset: 0; z-index: 9200;
  background: rgba(0,0,0,.28);
  display: none; align-items: center; justify-content: center;
  font-family: ${TOKENS.Font};
}
#obs-materials-overlay.is-open { display: flex; }
#obs-materials {
  width: min(980px, 97vw); max-height: min(820px, 94vh);
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextBrush};
  border-radius: 12px; border: 1px solid ${TOKENS.BorderBrush};
  box-shadow: 0 16px 48px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
  display: flex; flex-direction: column; overflow: hidden;
}
#obs-materials .mat-hdr {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.BgBrush};
}
#obs-materials .mat-hdr h2 { margin: 0; font-size: 16px; font-weight: 600; flex: 1; }
#obs-materials .mat-sub { font-size: 12px; color: ${TOKENS.TextMutedBrush}; }
#obs-materials .mat-close {
  width: 32px; height: 32px; border-radius: 6px; border: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; font-size: 16px;
}
#obs-materials .mat-body {
  flex: 1; overflow: auto; padding: 16px 18px; background: ${TOKENS.BgBrush};
  display: grid; grid-template-columns: 280px 1fr; gap: 16px; align-items: start;
}
#obs-materials .mat-hint { font-size: 11px; color: ${TOKENS.TextMutedBrush}; margin: 4px 0 10px; }
#obs-materials .mat-list {
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 8px; overflow: hidden;
}
#obs-materials .mat-row {
  display: flex; gap: 8px; align-items: center; width: 100%; text-align: start;
  padding: 7px 10px; border: none; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: transparent; cursor: pointer; font: 400 12px ${TOKENS.Font};
  color: ${TOKENS.TextBrush};
}
#obs-materials .mat-row.active { background: #E5F1FB; font-weight: 600; }
#obs-materials .mat-swatch {
  width: 14px; height: 14px; border-radius: 3px; flex-shrink: 0;
  border: 1px solid ${TOKENS.BorderBrush};
}
#obs-materials .mat-card {
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 8px; padding: 14px;
}
#obs-materials .mat-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 10px; margin-bottom: 12px;
}
#obs-materials label.mat-field { font: 600 12px ${TOKENS.Font}; display: block; }
#obs-materials select, #obs-materials input[type="text"],
#obs-materials input[type="number"] {
  height: 30px; padding: 0 8px; border-radius: 6px; box-sizing: border-box;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 400 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; width: 100%;
  margin-top: 4px;
}
#obs-materials input[type="color"] {
  height: 30px; width: 52px; padding: 2px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  margin-top: 4px; vertical-align: middle;
}
#obs-materials table.mat-table { width: 100%; border-collapse: collapse; }
#obs-materials table.mat-table th {
  text-align: start; padding: 6px 8px; font: 600 11px ${TOKENS.Font};
  color: ${TOKENS.TextMutedBrush}; text-transform: uppercase; letter-spacing: .04em;
}
#obs-materials table.mat-table td { padding: 4px 8px; vertical-align: middle; }
#obs-materials .mat-btn {
  height: 32px; padding: 0 14px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 600 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; cursor: pointer;
}
#obs-materials .mat-btn.primary { background: ${TOKENS.AccentBrush}; color: #fff; border-color: ${TOKENS.AccentBrush}; }
#obs-materials .mat-btn.danger { color: ${TOKENS.ErrorBrush}; }
#obs-materials .mat-error { color: ${TOKENS.ErrorBrush}; font-size: 12px; margin: 8px 0; }
#obs-materials .mat-footer {
  display: flex; gap: 8px; justify-content: flex-end; align-items: center;
  padding: 12px 18px; border-top: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush};
}
`;
  document.head.appendChild(s);
}

function ensureRoot(): HTMLDivElement {
  if (root) return root;
  injectCss();
  root = document.createElement("div");
  root.id = "obs-materials-overlay";
  root.innerHTML = `<div id="obs-materials" role="dialog" aria-modal="true" aria-label="Materials"></div>`;
  root.addEventListener("click", (e) => {
    if (e.target === root) closeMaterialsDialog();
  });
  document.body.appendChild(root);
  return root;
}

function patternOptions(
  cur: string | null | undefined,
  context: "drafting" | "surface",
): string {
  let html = `<option value="" ${cur === undefined ? "selected" : ""}>Default</option>`;
  html += `<option value="__none__" ${cur === null ? "selected" : ""}>None</option>`;
  const offered = fillPatternsForContext(context, fillPatternsStore.list());
  for (const p of offered) {
    html += `<option value="${escapeHtml(p.id)}" ${cur === p.id ? "selected" : ""}>${escapeHtml(p.name)}${p.kind === "model" ? " (model)" : ""}</option>`;
  }
  if (cur && !offered.some((p) => p.id === cur)) {
    html += `<option value="${escapeHtml(cur)}" selected>${escapeHtml(cur)} (missing)</option>`;
  }
  return html;
}

function layerRow(key: LayerKey, label: string, context: "drafting" | "surface"): string {
  const layer: MaterialPatternLayer = draft?.graphics?.[key] ?? {};
  const colorMode = layer.color === undefined ? "default"
    : layer.color === null ? "none" : "color";
  return `<tr data-mat-layer="${key}">
    <td style="font:600 12px ${TOKENS.Font}">${label}</td>
    <td><select data-layer-pattern title="${label} pattern">${patternOptions(layer.pattern, context)}</select></td>
    <td style="white-space:nowrap">
      <select data-layer-colormode title="${label} colour" style="width:96px">
        <option value="default" ${colorMode === "default" ? "selected" : ""}>Default</option>
        <option value="color" ${colorMode === "color" ? "selected" : ""}>Colour</option>
        <option value="none" ${colorMode === "none" ? "selected" : ""}>None</option>
      </select>
      <input type="color" data-layer-color value="${escapeHtml(layer.color ?? "#9ca3af")}"
        ${colorMode === "color" ? "" : "disabled"} title="${label} colour value"/>
    </td>
  </tr>`;
}

/** Cut/surface preview swatch from the draft graphics. */
function previewSvg(band: "cut" | "surface"): string {
  const W = 180, H = 84;
  const fg = draft?.graphics?.[band === "cut" ? "cutForeground" : "surfaceForeground"];
  const bg = draft?.graphics?.[band === "cut" ? "cutBackground" : "surfaceBackground"];
  // 36 x 16.8 paper mm at 1:50 (5 px/paper mm) = 1.8 x 0.84 m world
  // polygon — bounded geometry at true spacing (fillPatternPreviewFrame).
  const frame = fillPatternPreviewFrame(W, H);
  const poly = frame.polygon;
  const px = (v: number) => v * frame.pxPerWorldUnit;
  const layer = (l: MaterialPatternLayer | undefined, fallback: string): string => {
    if (!l || (l.pattern === undefined && l.color === undefined)) return "";
    const color = l.color ?? fallback;
    if (!l.pattern) {
      return l.color ? `<rect width="${W}" height="${H}" fill="${escapeHtml(color)}"/>` : "";
    }
    const geo = generateFillPatternGeometry(l.pattern, poly, frame.viewScale, fillPatternsStore.list());
    const clipped = clipLinesToPolygon(
      geo.lines.map((q) => ({ x1: q.x0, y1: q.y0, x2: q.x1, y2: q.y1 })),
      poly.map(([x, y]) => ({ x, y })),
    );
    const lines = clipped.map((q) =>
      `<line x1="${px(q.x1).toFixed(1)}" y1="${(H - px(q.y1)).toFixed(1)}" x2="${px(q.x2).toFixed(1)}" y2="${(H - px(q.y2)).toFixed(1)}" stroke="${escapeHtml(color)}" stroke-width="1"/>`,
    ).join("");
    const dots = geo.dots.map((d) =>
      `<circle cx="${px(d.x).toFixed(1)}" cy="${(H - px(d.y)).toFixed(1)}" r="${Math.max(1, px(d.radius)).toFixed(1)}" fill="${escapeHtml(color)}"/>`,
    ).join("");
    return lines + dots;
  };
  return `<div>
    <div class="mat-hint" style="margin:0 0 4px">${band === "cut" ? "Cut" : "Surface"} preview (explicit layers only)</div>
    <svg width="${W}" height="${H}" style="background:#fff;border:1px solid ${TOKENS.BorderBrush};border-radius:6px">
      ${layer(bg, "#d1d5db")}${layer(fg, "#374151")}
    </svg></div>`;
}

function renderList(): string {
  ensureDefaultMaterials();
  const rows = listMaterials().map((m) => `
    <button type="button" class="mat-row ${selectedId === m.id ? "active" : ""}" data-mat-select="${escapeHtml(m.id)}">
      <span class="mat-swatch" style="background:${escapeHtml(m.color)}"></span>
      <span>${escapeHtml(m.name)}</span>
    </button>`).join("");
  return `<div>
    <div class="mat-hint">The project material library. Assign a material to an element
    (properties.material / materialId) and its graphics paint plan, section and elevation faces.</div>
    <div class="mat-list">${rows}</div>
    <div style="margin-top:10px">
      <button class="mat-btn primary" type="button" data-act="new">+ New Material</button>
    </div>
  </div>`;
}

function numField(
  field: string, label: string, value: number | undefined, step: string,
): string {
  return `<label class="mat-field">${label}
    <input type="number" step="${step}" data-mat-field="${field}"
      value="${value === undefined ? "" : value}"/></label>`;
}

function renderEditor(): string {
  if (!draft) {
    return `<div class="mat-card"><div class="mat-hint">Select a material, or create a new one.</div></div>`;
  }
  return `<div class="mat-card">
    <div class="mat-grid">
      <label class="mat-field">Name
        <input type="text" data-mat-field="name" value="${escapeHtml(draft.name)}"/></label>
      <label class="mat-field">Category
        <select data-mat-field="category">
          ${CATEGORIES.map((c) => `<option value="${c}" ${draft!.category === c ? "selected" : ""}>${c}</option>`).join("")}
        </select></label>
      <label class="mat-field">Colour<br/>
        <input type="color" data-mat-field="color" value="${escapeHtml(draft.color)}"/></label>
      ${numField("density", "Density kg/m³", draft.density, "1")}
      ${numField("thermalConductivity", "Thermal W/m·K", draft.thermalConductivity, "0.001")}
      ${numField("costPerUnit", "Cost / unit", draft.costPerUnit, "0.01")}
      <label class="mat-field">Unit
        <input type="text" data-mat-field="unit" value="${escapeHtml(draft.unit ?? "")}"/></label>
    </div>
    <div style="font:600 13px ${TOKENS.Font}">Graphics</div>
    <div class="mat-hint">Surface and cut foreground/background pattern + colour.
    Default inherits the name heuristic (nothing changes until you set a field);
    None means no pattern / no colour. Cut patterns are drafting patterns;
    surface patterns may also be model patterns (Manage ▸ Fill Patterns).</div>
    <table class="mat-table"><thead><tr>
      <th>Layer</th><th>Pattern</th><th>Colour</th>
    </tr></thead><tbody>
      ${LAYERS.map((l) => layerRow(l.key, l.label, l.context)).join("")}
    </tbody></table>
    <div style="display:flex;gap:16px;margin-top:12px;flex-wrap:wrap">
      ${previewSvg("cut")}${previewSvg("surface")}
    </div>
    ${draftError ? `<div class="mat-error">${escapeHtml(draftError)}</div>` : ""}
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="mat-btn primary" type="button" data-act="save">${draftIsNew ? "Create Material" : "Save Material"}</button>
      ${draftIsNew ? "" : `<button class="mat-btn danger" type="button" data-act="delete">Delete</button>`}
      <button class="mat-btn" type="button" data-act="cancel-edit">Cancel</button>
    </div>
  </div>`;
}

function renderBody(): void {
  const dialog = document.getElementById("obs-materials");
  if (!dialog) return;
  dialog.innerHTML = `
    <div class="mat-hdr">
      <h2>Materials</h2>
      <span class="mat-sub">Manage ▸ Materials — the library travels with the project document</span>
      <button class="mat-close" data-act="close" aria-label="Close">×</button>
    </div>
    <div class="mat-body">${renderList()}${renderEditor()}</div>
    <div class="mat-footer">
      <span class="mat-hint" style="flex:1;margin:0">Precedence: object style &lt; material graphics &lt; VG category &lt; VG subcategory &lt; filter.</span>
      <button class="mat-btn primary" data-act="close">Done</button>
    </div>`;
  wireEvents(dialog);
}

function readDraftFromDom(dialog: HTMLElement): void {
  if (!draft) return;
  dialog.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-mat-field]")
    .forEach((el) => {
      const field = el.dataset.matField!;
      if (field === "density" || field === "thermalConductivity" || field === "costPerUnit") {
        const v = el.value.trim() === "" ? undefined : Number(el.value);
        (draft as unknown as Record<string, unknown>)[field] =
          v !== undefined && Number.isFinite(v) ? v : undefined;
      } else if (field === "unit") {
        draft!.unit = el.value.trim() || undefined;
      } else {
        (draft as unknown as Record<string, unknown>)[field] = el.value;
      }
    });
  const graphics: MaterialGraphics = {};
  dialog.querySelectorAll<HTMLElement>("tr[data-mat-layer]").forEach((tr) => {
    const key = tr.dataset.matLayer as LayerKey;
    const patternSel = tr.querySelector<HTMLSelectElement>("[data-layer-pattern]");
    const modeSel = tr.querySelector<HTMLSelectElement>("[data-layer-colormode]");
    const colorInp = tr.querySelector<HTMLInputElement>("[data-layer-color]");
    const layer: MaterialPatternLayer = {};
    if (patternSel) {
      if (patternSel.value === "__none__") layer.pattern = null;
      else if (patternSel.value) layer.pattern = patternSel.value;
    }
    if (modeSel?.value === "none") layer.color = null;
    else if (modeSel?.value === "color" && colorInp) layer.color = colorInp.value;
    if (layer.pattern !== undefined || layer.color !== undefined) {
      graphics[key] = layer;
    }
  });
  draft.graphics = Object.keys(graphics).length ? graphics : undefined;
}

function wireEvents(dialog: HTMLElement): void {
  dialog.querySelectorAll("[data-act=close]").forEach((el) => {
    el.addEventListener("click", () => closeMaterialsDialog());
  });
  dialog.querySelectorAll<HTMLElement>("[data-mat-select]").forEach((el) => {
    el.addEventListener("click", () => {
      selectedId = el.dataset.matSelect!;
      const mat = getMaterial(selectedId);
      draft = mat ? JSON.parse(JSON.stringify(mat)) as MaterialDef : null;
      draftIsNew = false;
      draftError = "";
      renderBody();
    });
  });
  dialog.querySelector("[data-act=new]")?.addEventListener("click", () => {
    draft = {
      id: "", name: "New Material", category: "other", color: "#94a3b8",
    };
    draftIsNew = true;
    draftError = "";
    selectedId = null;
    renderBody();
  });
  dialog.querySelector("[data-act=cancel-edit]")?.addEventListener("click", () => {
    draft = null;
    draftIsNew = false;
    draftError = "";
    renderBody();
  });
  dialog.querySelector("[data-act=save]")?.addEventListener("click", () => {
    if (!draft) return;
    readDraftFromDom(dialog);
    const name = draft.name.trim();
    if (!name) {
      draftError = "Material needs a name.";
      renderBody();
      return;
    }
    if (listMaterials().some((m) =>
      m.name.toLowerCase() === name.toLowerCase() && m.id !== selectedId)) {
      draftError = `A material named “${name}” already exists in this project.`;
      renderBody();
      return;
    }
    if (draftIsNew) {
      const created = addMaterial({ ...draft, name });
      selectedId = created.id;
      draft = JSON.parse(JSON.stringify(created)) as MaterialDef;
      draftIsNew = false;
    } else {
      const updated = updateMaterial(selectedId!, { ...draft, name });
      if (!updated) {
        draftError = "That material no longer exists — nothing was saved.";
        renderBody();
        return;
      }
      draft = JSON.parse(JSON.stringify(updated)) as MaterialDef;
    }
    draftError = "";
    coreNotify("success", `Material “${name}” saved`);
    renderBody();
  });
  dialog.querySelector("[data-act=delete]")?.addEventListener("click", async () => {
    if (!selectedId) return;
    if (!(await confirmDialog("Delete material",
      `Delete “${draft?.name ?? selectedId}”? Elements assigned to it keep the name and fall back to the heuristic graphics.`))) return;
    removeMaterial(selectedId);
    selectedId = null;
    draft = null;
    renderBody();
  });
  // Live preview + colour enablement while editing layers.
  dialog.querySelectorAll("[data-layer-pattern], [data-layer-colormode], [data-layer-color]")
    .forEach((el) => {
      el.addEventListener("change", () => {
        readDraftFromDom(dialog);
        renderBody();
      });
    });
}

export function openMaterialsDialog(materialId?: string): void {
  ensureDefaultMaterials();
  const overlay = ensureRoot();
  if (materialId && getMaterial(materialId)) {
    selectedId = materialId;
    draft = JSON.parse(JSON.stringify(getMaterial(materialId))) as MaterialDef;
    draftIsNew = false;
  } else if (!draft) {
    const first = listMaterials()[0];
    selectedId = first?.id ?? null;
    draft = first ? JSON.parse(JSON.stringify(first)) as MaterialDef : null;
    draftIsNew = false;
  }
  draftError = "";
  renderBody();
  overlay.classList.add("is-open");
}

export function closeMaterialsDialog(): void {
  root?.classList.remove("is-open");
}
