/**
 * Fill Patterns dialog (Batch 4 Wave 3) — Manage ▸ Fill Patterns.
 *
 * Revit's Additional Settings ▸ Fill Patterns: the unified BIM
 * registry (built-in tile + detail patterns, read-only) plus project
 * patterns defined as line families (angle / spacing / offset /
 * dash), drafting (paper-true) or model (model-true). Project
 * patterns persist in the project document; every save validates
 * and names its errors instead of silently dropping the pattern.
 * Pickers honour the kind: cut patterns and filled regions offer
 * drafting patterns only, surface patterns offer both.
 */

import {
  allFillPatterns,
  fillPatternIdForName,
  fillPatternPreviewFrame,
  generateFillPatternGeometry,
  type FillPatternKind,
  type FillPatternLineFamily,
  type UserFillPattern,
} from "./types";
import { fillPatternsStore } from "./store";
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

let root: HTMLDivElement | null = null;
let styleInjected = false;
let selectedId: string | null = null;
let draft: UserFillPattern | null = null;
let draftIsNew = false;
let draftErrors: string[] = [];

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function injectCss(): void {
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-fill-patterns-css";
  s.textContent = `
#obs-fill-patterns-overlay {
  position: fixed; inset: 0; z-index: 9200;
  background: rgba(0,0,0,.28);
  display: none; align-items: center; justify-content: center;
  font-family: ${TOKENS.Font};
}
#obs-fill-patterns-overlay.is-open { display: flex; }
#obs-fill-patterns {
  width: min(920px, 97vw); max-height: min(780px, 94vh);
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextBrush};
  border-radius: 12px; border: 1px solid ${TOKENS.BorderBrush};
  box-shadow: 0 16px 48px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
  display: flex; flex-direction: column; overflow: hidden;
}
#obs-fill-patterns .fp-hdr {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.BgBrush};
}
#obs-fill-patterns .fp-hdr h2 { margin: 0; font-size: 16px; font-weight: 600; flex: 1; }
#obs-fill-patterns .fp-sub { font-size: 12px; color: ${TOKENS.TextMutedBrush}; }
#obs-fill-patterns .fp-close {
  width: 32px; height: 32px; border-radius: 6px; border: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; font-size: 16px;
}
#obs-fill-patterns .fp-body {
  flex: 1; overflow: auto; padding: 16px 18px; background: ${TOKENS.BgBrush};
  display: grid; grid-template-columns: 300px 1fr; gap: 16px; align-items: start;
}
#obs-fill-patterns .fp-hint { font-size: 11px; color: ${TOKENS.TextMutedBrush}; margin: 4px 0 10px; }
#obs-fill-patterns .fp-list {
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 8px; overflow: hidden;
}
#obs-fill-patterns .fp-row {
  display: flex; gap: 8px; align-items: center; width: 100%; text-align: start;
  padding: 7px 10px; border: none; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: transparent; cursor: pointer; font: 400 12px ${TOKENS.Font};
  color: ${TOKENS.TextBrush};
}
#obs-fill-patterns .fp-row.active { background: #E5F1FB; font-weight: 600; }
#obs-fill-patterns .fp-kind {
  margin-inline-start: auto; font-size: 10px; color: ${TOKENS.TextMutedBrush};
  text-transform: uppercase; letter-spacing: .04em;
}
#obs-fill-patterns .fp-card {
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 8px; padding: 14px;
}
#obs-fill-patterns table.fp-table { width: 100%; border-collapse: collapse; }
#obs-fill-patterns table.fp-table th {
  text-align: start; padding: 6px 8px; font: 600 11px ${TOKENS.Font};
  color: ${TOKENS.TextMutedBrush}; text-transform: uppercase; letter-spacing: .04em;
}
#obs-fill-patterns table.fp-table td { padding: 4px 8px; }
#obs-fill-patterns select, #obs-fill-patterns input[type="text"],
#obs-fill-patterns input[type="number"] {
  height: 30px; padding: 0 8px; border-radius: 6px; box-sizing: border-box;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 400 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush};
}
#obs-fill-patterns .fp-btn {
  height: 32px; padding: 0 14px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 600 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; cursor: pointer;
}
#obs-fill-patterns .fp-btn.primary { background: ${TOKENS.AccentBrush}; color: #fff; border-color: ${TOKENS.AccentBrush}; }
#obs-fill-patterns .fp-btn.danger { color: ${TOKENS.ErrorBrush}; }
#obs-fill-patterns .fp-errors {
  color: ${TOKENS.ErrorBrush}; font-size: 12px; margin: 8px 0; padding-inline-start: 18px;
}
#obs-fill-patterns .fp-footer {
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
  root.id = "obs-fill-patterns-overlay";
  root.innerHTML = `<div id="obs-fill-patterns" role="dialog" aria-modal="true" aria-label="Fill Patterns"></div>`;
  root.addEventListener("click", (e) => {
    if (e.target === root) closeFillPatternsDialog();
  });
  document.body.appendChild(root);
  return root;
}

/** Preview SVG for a pattern id or a draft definition. */
function previewSvg(pattern: UserFillPattern | null, builtinId: string | null): string {
  const W = 260, H = 120;
  // Preview frame: 52 x 24 paper mm at 1:50 (5 px/paper mm), i.e. a
  // 2.6 x 1.2 m world polygon — bounded geometry, true spacing for
  // drafting and model patterns alike (see fillPatternPreviewFrame).
  const frame = fillPatternPreviewFrame(W, H);
  const poly = frame.polygon;
  const geo = pattern
    ? generateFillPatternGeometry(pattern.id, poly, frame.viewScale, [pattern])
    : generateFillPatternGeometry(builtinId, poly, frame.viewScale, fillPatternsStore.list());
  const clipped = clipLinesToPolygon(
    geo.lines.map((l) => ({ x1: l.x0, y1: l.y0, x2: l.x1, y2: l.y1 })),
    poly.map(([x, y]) => ({ x, y })),
  );
  const px = (v: number) => v * frame.pxPerWorldUnit;
  const lines = clipped.map((l) =>
    `<line x1="${px(l.x1).toFixed(1)}" y1="${(H - px(l.y1)).toFixed(1)}" x2="${px(l.x2).toFixed(1)}" y2="${(H - px(l.y2)).toFixed(1)}" stroke="#201F1E" stroke-width="1"/>`,
  ).join("");
  const dots = geo.dots.map((d) =>
    `<circle cx="${px(d.x).toFixed(1)}" cy="${(H - px(d.y)).toFixed(1)}" r="${Math.max(1, px(d.radius)).toFixed(1)}" fill="#201F1E"/>`,
  ).join("");
  return `<svg width="${W}" height="${H}" style="background:#fff;border:1px solid ${TOKENS.BorderBrush};border-radius:6px" aria-label="Pattern preview">${lines}${dots}</svg>`;
}

function renderList(): string {
  const patterns = allFillPatterns(fillPatternsStore.list());
  const rows = patterns.map((p) => `
    <button type="button" class="fp-row ${selectedId === p.id ? "active" : ""}" data-fp-select="${escapeHtml(p.id)}">
      <span>${escapeHtml(p.name)}</span>
      <span class="fp-kind">${p.builtin ? "built-in · " : ""}${p.kind}</span>
    </button>`).join("");
  return `
    <div>
      <div class="fp-hint">Drafting patterns are paper-true at every view scale; model patterns
      scale with the model. Cut patterns and filled regions offer drafting patterns only.</div>
      <div class="fp-list">${rows}</div>
      <div style="margin-top:10px">
        <button class="fp-btn primary" type="button" data-act="new">+ New Pattern</button>
      </div>
    </div>`;
}

function familyRow(fam: FillPatternLineFamily, i: number): string {
  return `<tr data-fp-family="${i}">
    <td><input type="number" step="1" data-fam="angleDeg" value="${fam.angleDeg}" style="width:76px" title="Line direction, degrees"/></td>
    <td><input type="number" step="0.1" min="0.2" data-fam="spacingMm" value="${fam.spacingMm}" style="width:86px" title="Spacing, mm"/></td>
    <td><input type="number" step="0.1" data-fam="offsetMm" value="${fam.offsetMm ?? 0}" style="width:86px" title="Perpendicular offset, mm"/></td>
    <td><input type="text" data-fam="dashMm" value="${fam.dashMm ? fam.dashMm.join(", ") : ""}" style="width:130px" placeholder="solid" title="Dash on/off lengths, mm, comma separated"/></td>
    <td><button class="fp-btn danger" type="button" data-fam-del="${i}" title="Remove line family">✕</button></td>
  </tr>`;
}

function renderEditor(): string {
  const patterns = allFillPatterns(fillPatternsStore.list());
  const selected = patterns.find((p) => p.id === selectedId) ?? null;
  if (!draft) {
    if (!selected) {
      return `<div class="fp-card"><div class="fp-hint">Select a pattern, or create a new project pattern.</div></div>`;
    }
    return `<div class="fp-card">
      <div style="font:600 14px ${TOKENS.Font}">${escapeHtml(selected.name)}</div>
      <div class="fp-hint">${selected.builtin
        ? "Built-in drafting pattern — read-only. Create a new pattern to define your own line families."
        : "Project pattern."}${selected.description ? ` ${escapeHtml(selected.description)}` : ""}</div>
      ${previewSvg(null, selected.id)}
    </div>`;
  }
  const errors = draftErrors.length
    ? `<ul class="fp-errors">${draftErrors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>`
    : "";
  return `<div class="fp-card">
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
      <label style="font:600 12px ${TOKENS.Font}">Name<br/>
        <input type="text" data-fp-name value="${escapeHtml(draft.name)}" style="width:220px"/></label>
      <label style="font:600 12px ${TOKENS.Font}">Type<br/>
        <select data-fp-kind title="Drafting: paper-true spacing. Model: spacing in model millimetres.">
          <option value="drafting" ${draft.kind === "drafting" ? "selected" : ""}>Drafting (paper-true)</option>
          <option value="model" ${draft.kind === "model" ? "selected" : ""}>Model (scales with model)</option>
        </select></label>
    </div>
    <div class="fp-hint">Spacing and dash are ${draft.kind === "model" ? "model" : "paper"} millimetres.
    Id: <code>${escapeHtml(draft.id)}</code>${draftIsNew ? "" : " — renaming changes the id; views and materials referencing the old id will lose the pattern."}</div>
    <table class="fp-table"><thead><tr>
      <th>Angle °</th><th>Spacing mm</th><th>Offset mm</th><th>Dash mm (on, off…)</th><th></th>
    </tr></thead><tbody>
      ${draft.lines.map(familyRow).join("")}
    </tbody></table>
    <div style="margin:8px 0">
      <button class="fp-btn" type="button" data-act="add-family">+ Line family</button>
    </div>
    ${previewSvg(draft, null)}
    ${errors}
    <div style="display:flex;gap:8px;margin-top:12px">
      <button class="fp-btn primary" type="button" data-act="save">${draftIsNew ? "Create Pattern" : "Save Pattern"}</button>
      ${draftIsNew ? "" : `<button class="fp-btn danger" type="button" data-act="delete">Delete</button>`}
      <button class="fp-btn" type="button" data-act="cancel-edit">Cancel</button>
    </div>
  </div>`;
}

function renderBody(): void {
  const dialog = document.getElementById("obs-fill-patterns");
  if (!dialog) return;
  dialog.innerHTML = `
    <div class="fp-hdr">
      <h2>Fill Patterns</h2>
      <span class="fp-sub">Manage ▸ Fill Patterns — project patterns travel with the project document</span>
      <button class="fp-close" data-act="close" aria-label="Close">×</button>
    </div>
    <div class="fp-body">${renderList()}${renderEditor()}</div>
    <div class="fp-footer">
      <span class="fp-hint" style="flex:1;margin:0">Used by material surface/cut graphics, VG surface/cut fill overrides, object styles and filled regions.</span>
      <button class="fp-btn primary" data-act="close">Done</button>
    </div>`;
  wireEvents(dialog);
}

function readDraftFromDom(dialog: HTMLElement): void {
  if (!draft) return;
  const nameEl = dialog.querySelector<HTMLInputElement>("[data-fp-name]");
  const kindEl = dialog.querySelector<HTMLSelectElement>("[data-fp-kind]");
  if (nameEl) {
    draft.name = nameEl.value;
    if (draftIsNew) draft.id = fillPatternIdForName(nameEl.value);
  }
  if (kindEl) draft.kind = kindEl.value as FillPatternKind;
  dialog.querySelectorAll<HTMLElement>("tr[data-fp-family]").forEach((tr) => {
    const i = Number(tr.dataset.fpFamily);
    const fam = draft!.lines[i];
    if (!fam) return;
    tr.querySelectorAll<HTMLInputElement>("[data-fam]").forEach((inp) => {
      const field = inp.dataset.fam!;
      if (field === "dashMm") {
        const parts = inp.value.split(/[,\s]+/).filter(Boolean).map(Number);
        fam.dashMm = parts.length ? parts : null;
      } else {
        (fam as unknown as Record<string, number>)[field] = Number(inp.value);
      }
    });
  });
}

function wireEvents(dialog: HTMLElement): void {
  dialog.querySelectorAll("[data-act=close]").forEach((el) => {
    el.addEventListener("click", () => closeFillPatternsDialog());
  });
  dialog.querySelectorAll<HTMLElement>("[data-fp-select]").forEach((el) => {
    el.addEventListener("click", () => {
      selectedId = el.dataset.fpSelect!;
      draftErrors = [];
      const user = fillPatternsStore.get(selectedId);
      draft = user ? JSON.parse(JSON.stringify(user)) as UserFillPattern : null;
      draftIsNew = false;
      renderBody();
    });
  });
  dialog.querySelector("[data-act=new]")?.addEventListener("click", () => {
    draft = {
      id: "my-pattern", name: "My Pattern", kind: "drafting",
      lines: [{ angleDeg: 45, spacingMm: 3 }],
    };
    draftIsNew = true;
    draftErrors = [];
    selectedId = null;
    renderBody();
  });
  dialog.querySelector("[data-act=add-family]")?.addEventListener("click", () => {
    readDraftFromDom(dialog);
    draft?.lines.push({ angleDeg: 0, spacingMm: 3 });
    renderBody();
  });
  dialog.querySelectorAll<HTMLElement>("[data-fam-del]").forEach((el) => {
    el.addEventListener("click", () => {
      readDraftFromDom(dialog);
      draft?.lines.splice(Number(el.dataset.famDel), 1);
      renderBody();
    });
  });
  dialog.querySelector("[data-act=cancel-edit]")?.addEventListener("click", () => {
    draft = null;
    draftIsNew = false;
    draftErrors = [];
    renderBody();
  });
  dialog.querySelector("[data-act=save]")?.addEventListener("click", () => {
    if (!draft) return;
    readDraftFromDom(dialog);
    if (!draftIsNew) draft.id = fillPatternIdForName(draft.name);
    const errors = draftIsNew
      ? fillPatternsStore.add(draft)
      : fillPatternsStore.update(selectedId!, draft);
    if (errors.length) {
      draftErrors = errors;
      renderBody();
      return;
    }
    selectedId = draft.id;
    draftIsNew = false;
    draftErrors = [];
    coreNotify("success", `Fill pattern “${draft.name}” saved`);
    renderBody();
  });
  dialog.querySelector("[data-act=delete]")?.addEventListener("click", async () => {
    if (!selectedId) return;
    const name = draft?.name ?? selectedId;
    if (!(await confirmDialog("Delete fill pattern",
      `Delete “${name}”? Materials, VG overrides and regions referencing it will draw without a pattern.`))) return;
    fillPatternsStore.remove(selectedId);
    selectedId = null;
    draft = null;
    renderBody();
  });
  // Live preview while editing numbers.
  dialog.querySelectorAll("[data-fp-name], [data-fp-kind], [data-fam]").forEach((el) => {
    el.addEventListener("change", () => {
      readDraftFromDom(dialog);
      renderBody();
    });
  });
}

export function openFillPatternsDialog(): void {
  const overlay = ensureRoot();
  if (!selectedId) {
    const first = allFillPatterns(fillPatternsStore.list())[0];
    selectedId = first?.id ?? null;
  }
  renderBody();
  overlay.classList.add("is-open");
}

export function closeFillPatternsDialog(): void {
  root?.classList.remove("is-open");
}
