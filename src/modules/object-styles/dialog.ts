/**
 * Object Styles dialog (Batch 4 Wave 2) — Manage ▸ Object Styles.
 *
 * Four tabs, Revit's Additional Settings in one place:
 *  - Object Styles: per-category (and subcategory) projection + cut
 *    weight / colour / line pattern. Values shown are the effective
 *    defaults; a field the user sets is marked and unifies every
 *    surface, an unset field keeps each surface's exact band ink.
 *  - Line Patterns: the BIM pattern registry, built-ins plus
 *    project patterns (name + dash in paper mm).
 *  - Line Styles: named weight+colour+pattern styles detail lines
 *    draw with; built-ins editable, user styles addable.
 *  - Line Weights: the pen-weight-by-scale table (mm), editable.
 *
 * Every edit writes the project store immediately (persisted in the
 * project document, views repaint via obs:vg-changed) — there is no
 * Apply step to forget, and no control here is decorative.
 */

import { STANDARD_CATEGORIES } from "../view-templates/types";
import {
  LINE_WEIGHT_SCALE_BANDS,
  allLinePatterns,
  allLineStyles,
  defaultObjectStyle,
  subcategoriesOf,
  subcategoryKey,
  type GraphicsBand,
  type ObjectStyleBand,
} from "./types";
import { objectStylesStore } from "./store";
import { fillPatternsForContext, FILL_PATTERN_NONE } from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";
import { notify as coreNotify } from "../../core/notify";
import { promptLine, confirmDialog } from "../../features/form-modal";

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

type Tab = "object-styles" | "line-patterns" | "line-styles" | "line-weights";
let root: HTMLDivElement | null = null;
let styleInjected = false;
let activeTab: Tab = "object-styles";
const expandedCategories = new Set<string>();

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function injectCss(): void {
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-object-styles-css";
  s.textContent = `
#obs-object-styles-overlay {
  position: fixed; inset: 0; z-index: 9200;
  background: rgba(0,0,0,.28);
  display: none; align-items: center; justify-content: center;
  font-family: ${TOKENS.Font};
}
#obs-object-styles-overlay.is-open { display: flex; }
#obs-object-styles {
  width: min(980px, 96vw); max-height: min(800px, 92vh);
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextBrush};
  border-radius: 12px; border: 1px solid ${TOKENS.BorderBrush};
  box-shadow: 0 16px 48px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
  display: flex; flex-direction: column; overflow: hidden;
}
#obs-object-styles .os-hdr {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.BgBrush};
}
#obs-object-styles .os-hdr h2 { margin: 0; font-size: 16px; font-weight: 600; flex: 1; }
#obs-object-styles .os-sub { font-size: 12px; color: ${TOKENS.TextMutedBrush}; }
#obs-object-styles .os-close {
  width: 32px; height: 32px; border-radius: 6px; border: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; font-size: 16px;
}
#obs-object-styles .os-tabs {
  display: flex; padding: 0 18px;
  border-bottom: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
}
#obs-object-styles .os-tab {
  padding: 10px 16px; border: none; background: transparent;
  font: 600 13px ${TOKENS.Font}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px;
}
#obs-object-styles .os-tab.active { color: ${TOKENS.AccentBrush}; border-bottom-color: ${TOKENS.AccentBrush}; }
#obs-object-styles .os-body { flex: 1; overflow: auto; padding: 16px 18px; background: ${TOKENS.BgBrush}; }
#obs-object-styles .os-hint { font-size: 11px; color: ${TOKENS.TextMutedBrush}; margin: 4px 0 10px; }
#obs-object-styles .os-group-hdr {
  font: 700 11px ${TOKENS.Font}; color: ${TOKENS.TextMutedBrush};
  text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 0 6px;
}
#obs-object-styles table.os-table {
  width: 100%; border-collapse: collapse; background: ${TOKENS.SurfaceBrush};
  border: 1px solid ${TOKENS.BorderBrush}; border-radius: 8px; overflow: hidden;
}
#obs-object-styles table.os-table th {
  text-align: start; padding: 8px 10px; font: 600 11px ${TOKENS.Font};
  color: ${TOKENS.TextMutedBrush}; background: #FAF9F8;
  border-bottom: 1px solid ${TOKENS.BorderBrush}; text-transform: uppercase;
  letter-spacing: 0.04em;
}
#obs-object-styles table.os-table td {
  padding: 6px 10px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  font: 400 12px ${TOKENS.Font}; vertical-align: middle;
}
#obs-object-styles table.os-table tr.os-subcat-row td { background: #FAF9F8; }
#obs-object-styles .os-set { font-weight: 700; color: ${TOKENS.AccentBrush}; }
#obs-object-styles select, #obs-object-styles input[type="text"], #obs-object-styles input[type="number"] {
  height: 30px; padding: 0 8px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 400 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush};
}
#obs-object-styles .os-btn {
  height: 32px; padding: 0 14px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 600 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; cursor: pointer;
}
#obs-object-styles .os-btn.primary { background: ${TOKENS.AccentBrush}; color: #fff; border-color: ${TOKENS.AccentBrush}; }
#obs-object-styles .os-expand {
  width: 18px; height: 18px; padding: 0; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 4px; background: ${TOKENS.SurfaceBrush}; cursor: pointer;
  font-size: 10px; line-height: 1; vertical-align: middle;
}
#obs-object-styles .os-footer {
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
  root.id = "obs-object-styles-overlay";
  root.innerHTML = `<div id="obs-object-styles" role="dialog" aria-modal="true" aria-label="Object Styles"></div>`;
  root.addEventListener("click", (e) => {
    if (e.target === root) closeObjectStylesDialog();
  });
  document.body.appendChild(root);
  return root;
}

function weightOptions(cur: number): string {
  let html = "";
  for (let w = 1; w <= 16; w++) {
    html += `<option value="${w}" ${cur === w ? "selected" : ""}>${w}</option>`;
  }
  return html;
}

function patternOptions(cur: string): string {
  return allLinePatterns(objectStylesStore.getState())
    .map((p) => `<option value="${escapeHtml(p.id)}" ${cur === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
    .join("");
}

/** Fill pattern options (Wave 3): default = material/heuristic,
 *  None = no pattern; cut band offers drafting patterns only. */
function fillPatternOptions(cur: string | null | undefined, band: GraphicsBand): string {
  let html = `<option value="" ${!cur ? "selected" : ""}>default</option>`;
  html += `<option value="${FILL_PATTERN_NONE}" ${cur === FILL_PATTERN_NONE ? "selected" : ""}>None</option>`;
  const offered = fillPatternsForContext(
    band === "cut" ? "drafting" : "surface", fillPatternsStore.list(),
  );
  for (const p of offered) {
    html += `<option value="${escapeHtml(p.id)}" ${cur === p.id ? "selected" : ""}>${escapeHtml(p.name)}${p.kind === "model" ? " (model)" : ""}</option>`;
  }
  if (cur && cur !== FILL_PATTERN_NONE && !offered.some((p) => p.id === cur)) {
    html += `<option value="${escapeHtml(cur)}" selected>${escapeHtml(cur)} (missing)</option>`;
  }
  return html;
}

/** Dash preview as an inline SVG line (paper mm scaled to px). */
function dashPreview(dash: number[] | null, color = "#111827"): string {
  const da = dash ? ` stroke-dasharray="${dash.map((n) => n * 6).join(" ")}"` : "";
  return `<svg width="110" height="10" aria-hidden="true"><line x1="2" y1="5" x2="108" y2="5" stroke="${escapeHtml(color)}" stroke-width="2"${da}/></svg>`;
}

function bandCells(key: string, band: GraphicsBand, isAnnotation = false): string {
  const state = objectStylesStore.getState();
  const explicit = state.objectStyles[key]?.[band];
  const dflt = defaultObjectStyle(key)[band];
  const weight = explicit?.weight ?? dflt.weight;
  const color = explicit?.color ?? dflt.color;
  const patternId = explicit?.patternId ?? dflt.patternId;
  const setCls = (field: keyof ObjectStyleBand) =>
    explicit && explicit[field] !== undefined ? ' class="os-set"' : "";
  const setTitle = (field: keyof ObjectStyleBand, label: string) =>
    explicit && explicit[field] !== undefined
      ? `${label} — set in this project (Reset row clears it)`
      : `${label} — default; editing sets it for the whole project`;
  return `
    <td${setCls("weight")}><select data-os-field="weight" data-os-band="${band}" title="${setTitle("weight", `${band} line weight`)}">${weightOptions(weight)}</select></td>
    <td${setCls("color")}><input type="color" data-os-field="color" data-os-band="${band}" value="${escapeHtml(color)}" title="${setTitle("color", `${band} line colour`)}"/></td>
    <td${setCls("patternId")}><select data-os-field="patternId" data-os-band="${band}" title="${setTitle("patternId", `${band} line pattern`)}">${patternOptions(patternId)}</select></td>
    <td${setCls("fillPattern")}>${isAnnotation
      ? `<select disabled title="Fill patterns do not apply to annotation categories"><option>—</option></select>`
      : `<select data-os-field="fillPattern" data-os-band="${band}" title="${setTitle("fillPattern", `${band} fill pattern (material graphics outrank it)`)}">${fillPatternOptions(explicit?.fillPattern, band)}</select>`}</td>`;
}

function renderObjectStylesTab(): string {
  const byGroup = new Map<string, typeof STANDARD_CATEGORIES>();
  for (const c of STANDARD_CATEGORIES) {
    if (!byGroup.has(c.group)) byGroup.set(c.group, []);
    byGroup.get(c.group)!.push(c);
  }
  const row = (key: string, labelHtml: string, isSub: boolean, isAnnotation = false): string => `
    <tr data-os-key="${escapeHtml(key)}"${isSub ? ' class="os-subcat-row"' : ""}>
      <td>${labelHtml}</td>
      ${bandCells(key, "projection", isAnnotation)}
      ${bandCells(key, "cut", isAnnotation)}
      <td><button class="os-btn" type="button" data-os-reset="${escapeHtml(key)}" title="Clear every set field for this row" style="height:26px;padding:0 8px">Reset</button></td>
    </tr>`;
  let html = `<div class="os-hint">Project-wide defaults. A field you set (shown bold blue) paints every view and surface; ` +
    `an unset field keeps each surface's own band ink exactly, so nothing changes until you set it. ` +
    `View Visibility/Graphics overrides these per view. Expand a category (▸) for its subcategories.</div>`;
  for (const [group, cats] of byGroup) {
    html += `<div class="os-group-hdr">${escapeHtml(group)}</div>`;
    html += `<div style="overflow-x:auto"><table class="os-table"><thead><tr>
      <th>Category</th>
      <th colspan="4">Projection — weight · colour · line pattern · fill pattern</th>
      <th colspan="4">Cut — weight · colour · line pattern · fill pattern</th>
      <th style="width:70px"></th>
    </tr></thead><tbody>`;
    for (const c of cats) {
      const subs = subcategoriesOf(c.id);
      const expanded = expandedCategories.has(c.id);
      const expander = subs.length
        ? `<button class="os-expand" type="button" data-os-expand="${c.id}" title="${expanded ? "Hide" : "Show"} subcategories">${expanded ? "▾" : "▸"}</button> `
        : "";
      html += row(c.id, `${expander}${escapeHtml(c.label)}`, false, group === "Annotation");
      if (expanded) {
        for (const sub of subs) {
          html += row(
            subcategoryKey(c.id, sub.id),
            `<span style="padding-inline-start:22px;color:${TOKENS.TextMutedBrush}">${escapeHtml(sub.label)}</span>`,
            true,
            group === "Annotation",
          );
        }
      }
    }
    html += `</tbody></table></div>`;
  }
  return html;
}

function renderLinePatternsTab(): string {
  const patterns = allLinePatterns(objectStylesStore.getState());
  const rows = patterns.map((p) => `
    <tr>
      <td>${escapeHtml(p.name)}${p.builtin ? "" : ' <span class="os-sub">(project)</span>'}</td>
      <td>${dashPreview(p.dash)}</td>
      <td>${p.dash ? p.dash.map((n) => n.toFixed(1)).join(", ") + " mm" : "Solid"}</td>
      <td>${p.builtin
        ? '<span class="os-sub">Built-in</span>'
        : `<button class="os-btn" type="button" data-pattern-del="${escapeHtml(p.id)}" style="height:26px;padding:0 8px">Delete</button>`}</td>
    </tr>`).join("");
  return `
    <div class="os-hint">BIM line patterns, dash lengths in paper millimetres. Patterns are picked in Object Styles, ` +
    `in Visibility/Graphics, and by line styles. CAD linetypes stay separate in the CAD editor.</div>
    <div style="margin-bottom:10px"><button class="os-btn primary" type="button" data-act="add-pattern">+ New Pattern…</button></div>
    <table class="os-table"><thead><tr><th>Name</th><th>Preview</th><th>Dash (mm)</th><th style="width:90px"></th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function renderLineStylesTab(): string {
  const styles = allLineStyles(objectStylesStore.getState());
  const rows = styles.map((ls) => {
    const pattern = allLinePatterns(objectStylesStore.getState())
      .find((p) => p.id === ls.patternId);
    return `
    <tr data-ls-id="${escapeHtml(ls.id)}">
      <td>${escapeHtml(ls.name)}${ls.builtin ? "" : ' <span class="os-sub">(project)</span>'}</td>
      <td>${dashPreview(pattern?.dash ?? null, ls.color)}</td>
      <td><select data-ls-field="weight" title="Line weight">${weightOptions(ls.weight)}</select></td>
      <td><input type="color" data-ls-field="color" value="${escapeHtml(ls.color)}" title="Line colour"/></td>
      <td><select data-ls-field="patternId" title="Line pattern">${patternOptions(ls.patternId)}</select></td>
      <td><button class="os-btn" type="button" data-ls-del="${escapeHtml(ls.id)}" style="height:26px;padding:0 8px"
        title="${ls.builtin ? "Revert this built-in style to its shipped values" : "Delete this line style"}">${ls.builtin ? "Revert" : "Delete"}</button></td>
    </tr>`;
  }).join("");
  return `
    <div class="os-hint">Named line styles. The Detail Line tool draws with the style picked in the Views panel; ` +
    `editing a style restyles every line drawn with it.</div>
    <div style="margin-bottom:10px"><button class="os-btn primary" type="button" data-act="add-line-style">+ New Line Style…</button></div>
    <table class="os-table"><thead><tr><th>Name</th><th>Preview</th><th>Weight</th><th>Colour</th><th>Pattern</th><th style="width:80px"></th></tr></thead>
    <tbody>${rows}</tbody></table>`;
}

function renderLineWeightsTab(): string {
  const table = objectStylesStore.getState().lineWeightTable;
  const head = LINE_WEIGHT_SCALE_BANDS.map((b) => `<th>1:${b}</th>`).join("");
  const rows = table.map((row, i) => `
    <tr>
      <td><strong>${i + 1}</strong></td>
      ${row.map((mm, j) => `<td><input type="number" step="0.01" min="0.01" max="10"
        data-lw-weight="${i + 1}" data-lw-band="${j}" value="${mm.toFixed(3)}"
        title="Pen ${i + 1} at 1:${LINE_WEIGHT_SCALE_BANDS[j]}, mm on paper" style="width:74px"/></td>`).join("")}
    </tr>`).join("");
  return `
    <div class="os-hint">Pen width in millimetres on paper, by weight and view scale. The 1:50 column is the ` +
    `historical ladder; smaller scales draw relatively heavier pens. The Plan Workspace derives its screen ` +
    `ratios from this same table at the view's scale.</div>
    <div style="margin-bottom:10px"><button class="os-btn" type="button" data-act="reset-weights">Reset table to defaults</button></div>
    <div style="overflow-x:auto"><table class="os-table"><thead><tr><th>Weight</th>${head}</tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function renderBody(): void {
  const dialog = document.getElementById("obs-object-styles");
  if (!dialog) return;
  const tabContent = activeTab === "object-styles" ? renderObjectStylesTab()
    : activeTab === "line-patterns" ? renderLinePatternsTab()
    : activeTab === "line-styles" ? renderLineStylesTab()
    : renderLineWeightsTab();
  const tabBtn = (id: Tab, label: string) =>
    `<button class="os-tab ${activeTab === id ? "active" : ""}" data-os-tab="${id}">${label}</button>`;
  dialog.innerHTML = `
    <div class="os-hdr">
      <div style="flex:1">
        <h2>Object Styles</h2>
        <div class="os-sub">Project graphics defaults — saved in the project, applied immediately</div>
      </div>
      <button class="os-close" data-act="close" title="Close">✕</button>
    </div>
    <div class="os-tabs">
      ${tabBtn("object-styles", "Object Styles")}
      ${tabBtn("line-patterns", "Line Patterns")}
      ${tabBtn("line-styles", "Line Styles")}
      ${tabBtn("line-weights", "Line Weights")}
    </div>
    <div class="os-body">${tabContent}</div>
    <div class="os-footer">
      <span class="os-hint" style="flex:1;margin:0">Precedence: object style &lt; material graphics (fill) &lt; view VG category &lt; VG subcategory &lt; filter.</span>
      <button class="os-btn primary" data-act="close">Done</button>
    </div>`;
  wireEvents(dialog);
}

function slugify(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    || `style-${Date.now().toString(36)}`;
}

function wireEvents(dialog: HTMLElement): void {
  dialog.querySelectorAll("[data-os-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      activeTab = (el as HTMLElement).dataset.osTab as Tab;
      renderBody();
    });
  });
  dialog.querySelectorAll("[data-act=close]").forEach((el) => {
    el.addEventListener("click", () => closeObjectStylesDialog());
  });
  dialog.querySelectorAll("button[data-os-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = (btn as HTMLElement).dataset.osExpand!;
      if (expandedCategories.has(cat)) expandedCategories.delete(cat);
      else expandedCategories.add(cat);
      renderBody();
    });
  });
  dialog.querySelectorAll("tr[data-os-key]").forEach((tr) => {
    const key = (tr as HTMLElement).dataset.osKey!;
    tr.querySelectorAll("[data-os-field]").forEach((el) => {
      el.addEventListener("change", () => {
        const field = (el as HTMLElement).dataset.osField as keyof ObjectStyleBand;
        const band = (el as HTMLElement).dataset.osBand as GraphicsBand;
        const raw = (el as HTMLInputElement | HTMLSelectElement).value;
        objectStylesStore.setObjectStyleField(
          key, band, field,
          field === "weight" ? Number(raw) : raw === "" ? null : raw,
        );
        renderBody();
      });
    });
  });
  dialog.querySelectorAll("button[data-os-reset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      objectStylesStore.resetObjectStyle((btn as HTMLElement).dataset.osReset!);
      renderBody();
    });
  });
  dialog.querySelectorAll("button[data-pattern-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = (btn as HTMLElement).dataset.patternDel!;
      if (!(await confirmDialog("Delete line pattern",
        "Delete this project line pattern? Rows using it keep their ink until re-picked."))) return;
      objectStylesStore.removeLinePattern(id);
      renderBody();
    });
  });
  dialog.querySelectorAll("tr[data-ls-id]").forEach((tr) => {
    const id = (tr as HTMLElement).dataset.lsId!;
    tr.querySelectorAll("[data-ls-field]").forEach((el) => {
      el.addEventListener("change", () => {
        const cur = allLineStyles(objectStylesStore.getState()).find((s) => s.id === id);
        if (!cur) return;
        const field = (el as HTMLElement).dataset.lsField!;
        const raw = (el as HTMLInputElement | HTMLSelectElement).value;
        objectStylesStore.upsertLineStyle({
          ...cur,
          [field]: field === "weight" ? Number(raw) : raw,
        });
        renderBody();
      });
    });
  });
  dialog.querySelectorAll("button[data-ls-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      objectStylesStore.removeLineStyle((btn as HTMLElement).dataset.lsDel!);
      renderBody();
    });
  });
  dialog.querySelectorAll("input[data-lw-weight]").forEach((el) => {
    el.addEventListener("change", () => {
      const input = el as HTMLInputElement;
      const ok = objectStylesStore.setLineWeightMm(
        Number(input.dataset.lwWeight), Number(input.dataset.lwBand), Number(input.value),
      );
      if (!ok) {
        coreNotify("warn", "Line weight must be a positive width in mm — value not saved");
      }
      renderBody();
    });
  });
  dialog.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = (btn as HTMLElement).dataset.act;
      if (act === "add-pattern") {
        const name = await promptLine("New line pattern", "Pattern name", "My Pattern");
        if (!name?.trim()) return;
        const dashRaw = await promptLine(
          "New line pattern",
          "Dash lengths in paper mm, comma separated (dash, gap, …)",
          "3, 1.5, 0.5, 1.5",
        );
        if (!dashRaw) return;
        const dash = dashRaw.split(/[,\s]+/).filter(Boolean).map(Number);
        if (!dash.length || dash.some((n) => !Number.isFinite(n) || n <= 0)) {
          coreNotify("warn", "Dash lengths must be positive numbers in mm — pattern not created");
          return;
        }
        const id = slugify(name);
        if (!objectStylesStore.addLinePattern({ id, name: name.trim(), dash, builtin: false })) {
          coreNotify("warn", `A pattern named “${name.trim()}” already exists`);
          return;
        }
        renderBody();
      } else if (act === "add-line-style") {
        const name = await promptLine("New line style", "Line style name", "My Line Style");
        if (!name?.trim()) return;
        const id = slugify(name);
        if (allLineStyles(objectStylesStore.getState()).some((s) => s.id === id)) {
          coreNotify("warn", `A line style named “${name.trim()}” already exists`);
          return;
        }
        objectStylesStore.upsertLineStyle({
          id, name: name.trim(), weight: 4, color: "#111827",
          patternId: "solid", builtin: false,
        });
        renderBody();
      } else if (act === "reset-weights") {
        objectStylesStore.resetLineWeightTable();
        renderBody();
      }
    });
  });
}

export function openObjectStylesDialog(tab: Tab = "object-styles"): void {
  ensureRoot();
  activeTab = tab;
  renderBody();
  root!.classList.add("is-open");
}

export function closeObjectStylesDialog(): void {
  if (root) root.classList.remove("is-open");
}
